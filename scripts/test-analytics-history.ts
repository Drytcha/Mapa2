import { fullDutyCode } from "../src/lib/core/dutyCode";
import assert from "node:assert/strict";
import {
  MAX_HISTORY_DAYS,
  clearAllHistoryRecords,
  computeHistoryAnalytics,
  computeLiveAnalytics,
  loadAllHistoryRecords,
  recordLiveVehiclesToHistory,
  shiftDateIdDays,
} from "../src/lib/analyticsHistoryStore";
import type { LiveBusVehicle } from "../src/lib/types";

function makeBus(overrides: Partial<LiveBusVehicle>): LiveBusVehicle {
  return {
    vehicleId: "415",
    model: null,
    operatorKey: "ska",
    operatorName: "ŚKA",
    operatorSource: "auto",
    routeName: "2",
    routeColor: "#0d4f3b",
    brigade: "2/03",
    kursowka: "2/03",
    dutyCode: "2/03",
    dutyStatus: "confirmed",
    tripId: null,
    headsign: "Piaskowa Góra",
    lat: 50.77,
    lon: 16.28,
    delaySeconds: 300,
    bearing: 0,
    speedKmh: 30,
    timestamp: Date.now(),
    upcomingStops: [],
    ...overrides,
  };
}

assert.equal(fullDutyCode("03"), null);
assert.equal(fullDutyCode("3"), null);
assert.equal(fullDutyCode("18/03"), "18/03");
assert.equal(fullDutyCode("8/02"), "8/02");
assert.equal(fullDutyCode("WY/04"), null);

await clearAllHistoryRecords();

// Wyłączenie technicznych kodów także z lokalnego zapisu i analityki live.
const excluded = [" PRZ ", "wy", "Zj"].map((routeName, i) =>
  makeBus({ vehicleId: `x${i}`, routeName }),
);
assert.equal(await recordLiveVehiclesToHistory(excluded), 0);
assert.equal((await loadAllHistoryRecords()).length, 0);
assert.equal(computeLiveAnalytics([...excluded, makeBus({ routeName: "S1" })]).totalVehicles, 1);

// #352: numer linii nie jest numerem brygady, a zero bez danych nie oznacza punktualności.
const uncertain = makeBus({
  vehicleId: "352",
  routeName: "8",
  brigade: "04",
  kursowka: "",
  dutyCode: null,
  dutyStatus: "unresolved",
  headsign: null,
  upcomingStops: [],
  delaySeconds: 0,
  delayKnown: false,
});
const unknownAnalytics = computeLiveAnalytics([uncertain]);
assert.equal(unknownAnalytics.rows[0].brigade, "—");
assert.equal(unknownAnalytics.rows[0].delayKnown, false);
assert.equal(unknownAnalytics.measuredVehicles, 0);
assert.equal(unknownAnalytics.highestDelay, null);
// Kurs z nieznanym opóźnieniem MUSI trafić do historii (tak jeździ linia 30:
// delay 0, headsign null, brak upcomingStops). Wcześniej był połykany i historia
// tej linii była pusta, choć autobusy jeździły. Pomiar zostaje `null`.
assert.equal(await recordLiveVehiclesToHistory([uncertain]), 1);
const unknownTrips = await loadAllHistoryRecords();
assert.equal(unknownTrips.length, 1);
assert.equal(unknownTrips[0].lastDelayMin, null);
assert.equal(unknownTrips[0].maxDelayMin, null);
assert.equal(unknownTrips[0].line, "8");
await clearAllHistoryRecords();
const crossLine = computeLiveAnalytics([
  makeBus({ routeName: "8", brigade: "04", kursowka: "18/04", dutyCode: "18/04" }),
]);
assert.equal(crossLine.rows[0].line, "8");
assert.equal(crossLine.rows[0].brigade, "18/04");
const { hasUsableDelay } = await import("../src/lib/core/delayQuality");
assert.equal(hasUsableDelay({ delay: 0, headsign: null, upcomingStops: [] }), false);
assert.equal(hasUsableDelay({ delay: null, headsign: "Cel" }), false);
assert.equal(hasUsableDelay({ delay: 0, headsign: "Cel" }), false);
assert.equal(
  hasUsableDelay({
    delay: 0,
    headsign: "Cel",
    timestamp: 1_800_000_000_000,
    upcomingStops: [{ scheduledDeparture: 1_800_000_900_000 }],
  }),
  false,
);
assert.equal(
  hasUsableDelay({
    delay: 0,
    headsign: "Cel",
    timestamp: 1_800_000_000_000,
    upcomingStops: [{ scheduledDeparture: 1_800_000_060_000 }],
  }),
  true,
);
assert.equal(hasUsableDelay({ delay: 30000, headsign: null }), true);

// 1. Live analytics
const live = computeLiveAnalytics([
  makeBus({ vehicleId: "415", routeName: "2", delaySeconds: 300 }), // +5 min
  makeBus({ vehicleId: "307", routeName: "EX", delaySeconds: -120 }), // -2 min
  makeBus({ vehicleId: "350", routeName: "C", delaySeconds: 60 }), // +1 min
]);
assert.equal(live.totalVehicles, 3);
assert.equal(live.highestDelay?.vehicleId, "415");
assert.equal(live.highestDelay?.delayMin, 5);
assert.equal(live.lowestDelay?.vehicleId, "307");
assert.equal(live.lowestDelay?.delayMin, -2);
assert.equal(live.medianDelayMin, 1);

const missing = makeBus({
  headsign: null,
  upcomingStops: [{ sequence: 1, name: "Następny", scheduledArrival: 1, scheduledDeparture: 1 }],
});
assert.equal(computeLiveAnalytics([missing]).rows[0].destination, "—");
assert.equal(
  computeLiveAnalytics([missing], new Map([["415", "Końcowy GTFS"]])).rows[0].destination,
  "Końcowy GTFS",
);
assert.equal(
  computeLiveAnalytics([makeBus({ headsign: "Tablica GPS" })], new Map([["415", "Końcowy GTFS"]]))
    .rows[0].destination,
  "Końcowy GTFS",
);

// 2. Recording + 30-day retention pruning
const nowMs = new Date("2026-12-02T15:30:00").getTime();
const oldMs = new Date(
  `${shiftDateIdDays("2026-12-02", -(MAX_HISTORY_DAYS + 5))}T10:00:00`,
).getTime();

await recordLiveVehiclesToHistory(
  [makeBus({ vehicleId: "999", routeName: "8", delaySeconds: 120 })],
  oldMs,
);
await recordLiveVehiclesToHistory(
  [
    makeBus({ vehicleId: "415", routeName: "2", delaySeconds: 300 }), // +5 min (late)
    makeBus({ vehicleId: "350", routeName: "C", delaySeconds: 60 }), // +1 min (on time)
    makeBus({ vehicleId: "307", routeName: "EX", delaySeconds: -120 }), // -2 min (early)
  ],
  nowMs,
);

const stored = await loadAllHistoryRecords();
assert.equal(stored.length, 3, "Rekordy starsze niż 30 dni powinny zostać automatycznie usunięte");
assert.ok(
  stored.every((r) => r.vehicleId !== "999"),
  "Stary rekord sprzed > 30 dni został usunięty",
);

// 3. History analytics
const hist = computeHistoryAnalytics(stored, {
  days: 7,
  line: "all",
  timeOfDay: "all",
  referenceDateId: "2026-12-02",
});
assert.equal(hist.totalTrips, 3);
assert.equal(hist.onTimePct, 33);
assert.equal(hist.latePct, 33);
assert.equal(hist.earlyPct, 33);
assert.equal(hist.distribution.early, 1);
assert.equal(hist.distribution.onTime, 1);
assert.equal(hist.distribution.late4to9, 1);

await clearAllHistoryRecords();
console.log("OK: analityka na żywo, historia kursów i retencja 30 dni (IndexedDB/fallback)");

// Zdalna historia jest stronicowana; błąd pobrania nie udaje pełnego sukcesu.
const { loadHistoryWithStatus, loadHourlyObservations, loadStopObservations } =
  await import("../src/lib/analyticsHistoryStore");
const originalFetch = globalThis.fetch;
Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
try {
  let calls = 0;
  globalThis.fetch = async (input) => {
    calls++;
    const url = String(input);
    const offset = Number(new URL(url, "https://example.test").searchParams.get("offset"));
    const data = offset === 0 ? [stored[0], stored[0]] : [stored[0]];
    return Response.json({ dbConfigured: true, limit: 2, records: data });
  };
  const paged = await loadHistoryWithStatus();
  assert.equal(paged.remoteAvailable, true);
  assert.equal(calls, 2);
  globalThis.fetch = async () =>
    Response.json({ dbConfigured: true, limit: 2, records: [{ ...stored[0], brigade: "03" }] });
  assert.equal(
    (await loadHistoryWithStatus()).records[0].brigade,
    "—",
    "stara historia nie pokazuje numeru jako brygady",
  );
  const cursorQueries: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "https://example.test");
    const cursor = url.searchParams.get("cursor");
    cursorQueries.push(cursor ?? "first");
    assert.equal(
      cursor ? url.searchParams.has("offset") : url.searchParams.get("offset"),
      cursor ? false : "0",
    );
    return cursor
      ? Response.json({ dbConfigured: true, limit: 2, records: [stored[0]], nextCursor: null })
      : Response.json({
          dbConfigured: true,
          limit: 2,
          records: [stored[0], stored[0]],
          nextCursor: "next-page",
        });
  };
  assert.equal((await loadHistoryWithStatus()).remoteAvailable, true);
  assert.deepEqual(cursorQueries, ["first", "next-page"]);
  const stopQueries: string[] = [];
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "https://example.test");
    const cursor = url.searchParams.get("cursor");
    stopQueries.push(cursor ?? "first");
    const row = { line: "S1" };
    return cursor
      ? Response.json({ dbConfigured: true, limit: 1, records: [], nextCursor: null })
      : Response.json({ dbConfigured: true, limit: 1, records: [row], nextCursor: "stop-next" });
  };
  const stopRecords = await loadStopObservations({
    fromDate: "2026-12-01",
    toDate: "2026-12-05",
    line: "S1",
    vehicle: "",
  });
  assert.equal(stopRecords?.length, 1);
  assert.deepEqual(stopQueries, ["first", "stop-next"]);
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    return attempts < 3
      ? new Response("temporary", { status: 503 })
      : Response.json({ dbConfigured: true, limit: 20, records: [] });
  };
  assert.equal((await loadHistoryWithStatus()).remoteAvailable, true);
  assert.equal(attempts, 3);
  globalThis.fetch = async () => new Response("bad", { status: 503 });
  assert.equal((await loadHistoryWithStatus()).remoteAvailable, false);
  assert.equal(await loadHourlyObservations(), null);
} finally {
  globalThis.fetch = originalFetch;
  Reflect.deleteProperty(globalThis, "window");
}
