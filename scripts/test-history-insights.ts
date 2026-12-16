import assert from "node:assert/strict";
import {
  findOfflineVehicles,
  filterHistory,
  filterHistoryVehicle,
  summarizeDelay,
} from "../src/lib/historyInsights";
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
assert.deepEqual(
  filterHistoryVehicle(rows, "404").map((row) => row.line),
  ["2", "18"],
);
assert.equal(filterHistoryVehicle(rows, "").length, rows.length);
assert.equal(filterHistoryVehicle(rows, "missing").length, 0);
const hourlySamples = [
  { vehicleId: "404", hour: 8 },
  { vehicleId: "405", hour: 8 },
];
assert.deepEqual(filterHistoryVehicle(hourlySamples, "404"), [hourlySamples[0]]);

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

const { HISTORY_HOUR_PRESETS, matchesHistoryRange, validHistoryRange } =
  await import("../src/lib/historyRange");
const interval = { fromDate: "2026-12-01", toDate: "2026-12-03", fromHour: 6, toHour: 9 };
assert.equal(validHistoryRange(interval, "2026-09-05", "2026-12-03"), true);
assert.equal(matchesHistoryRange({ dateId: "2026-12-01", hour: 6 }, interval), true);
assert.equal(matchesHistoryRange({ dateId: "2026-12-03", hour: 8 }, interval), true);
assert.equal(matchesHistoryRange({ dateId: "2026-12-03", hour: 9 }, interval), false);
assert.equal(matchesHistoryRange({ dateId: "2026-12-04", hour: 6 }, interval), false);
assert.equal(
  validHistoryRange({ ...interval, fromDate: "2026-12-04" }, "2026-09-05", "2026-12-03"),
  false,
);
assert.equal(
  validHistoryRange({ ...interval, fromDate: "2026-02-30" }, "2026-01-01", "2026-12-03"),
  false,
);
assert.equal(
  validHistoryRange({ ...interval, fromHour: 6, toHour: 6 }, "2026-09-05", "2026-12-03"),
  false,
);
const overnight = { ...interval, fromHour: 22, toHour: 6 };
assert.equal(validHistoryRange(overnight, "2026-09-05", "2026-12-03"), true);
assert.equal(matchesHistoryRange({ dateId: "2026-12-02", hour: 23 }, overnight), true);
assert.equal(matchesHistoryRange({ dateId: "2026-12-03", hour: 5 }, overnight), true);
assert.equal(matchesHistoryRange({ dateId: "2026-12-03", hour: 6 }, overnight), false);
assert.equal(HISTORY_HOUR_PRESETS.morning.fromHour, 6);
assert.equal(HISTORY_HOUR_PRESETS.afternoon.toHour, 18);

const { historyDelayDistribution } = await import("../src/lib/historyInsights");
assert.deepEqual(
  historyDelayDistribution(
    [-2, -1, 0, 1, 3, 4, 9, 10, 14, 15, Number.NaN].map((lastDelayMin) => ({ lastDelayMin })),
  ),
  {
    early: 1,
    onTime: 2,
    smallDelay: 2,
    late4to9: 2,
    late10to14: 2,
    late15plus: 1,
  },
);
